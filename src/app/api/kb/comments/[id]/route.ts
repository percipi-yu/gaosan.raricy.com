import { softDeleteKbComment } from '@/lib/kb-comment-service';
import { getCurrentUser } from '@/lib/auth';
import { apiErr } from '@/lib/format';

// DELETE /api/kb/comments/:id — 软删知识库评论（作者本人，或管理员及以上）。
//
// body（可选）：{ reason?: string } —— 管理员删**他人**评论时必填，理由进 AdminActionLog
//（/audit 公示与用户申诉的数据来源）。
//
// 全站口径：永不物理删除。软删只翻 is_deleted，正文在库里原样保留，
// 「抹掉正文」发生在序列化层 —— 所以评论区只剩一条占位（有子回复时）。
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return apiErr(401, '请先登录');

  const body = (await req.json().catch(() => ({}))) as { reason?: unknown };
  const reason = typeof body.reason === 'string' ? body.reason : undefined;

  const { id } = await ctx.params;
  const res = await softDeleteKbComment(id, { id: user.id, role: user.role ?? undefined }, reason);
  if (res.ok) return Response.json({ code: 200, message: '评论已删除' });

  const code =
    res.error === 'notFound'
      ? 404
      : res.error === 'forbidden'
        ? 403
        : 400;
  return apiErr(code, res.message);
}
