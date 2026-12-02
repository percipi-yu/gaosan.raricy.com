import { getCurrentUser, hasVolunteerRights } from '@/lib/auth';
import { apiErr } from '@/lib/format';
import { kbErrorStatus, KbError, reviewKbEntry, type KbReviewAction } from '@/lib/kb-service';

const ACTIONS: readonly KbReviewAction[] = ['approve', 'reject', 'retire'];

// POST /api/kb/:id/review —— 审核（志愿者及以上）。
//
// 【档位】volunteer / admin / owner 都能审（设计文档：知识库由志愿者及以上审核）。
// 页面闸门与接口闸门同档，两处都自己判 —— 只藏按钮挡不住直接 POST。
// 动作语义与状态机在 kb-service.reviewKbEntry：approve/reject 只作用于 pending，
// retire 只作用于 approved；退回必须给理由。
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return apiErr(401, '请先登录');
  if (!hasVolunteerRights(user)) return apiErr(403, '需要志愿者及以上权限');

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return apiErr(400, '请求格式错误');

  const action = body.action;
  if (typeof action !== 'string' || !(ACTIONS as readonly string[]).includes(action)) {
    return apiErr(400, '审核动作非法');
  }

  const { id } = await ctx.params;
  try {
    const result = await reviewKbEntry({
      id,
      reviewer: { id: user.id, role: user.role ?? 'user' },
      action: action as KbReviewAction,
      reason: body.reason,
      expectedRevision:
        typeof body.revision === 'number' && Number.isFinite(body.revision)
          ? body.revision
          : undefined,
    });
    return Response.json({ code: 200, message: '已处理', data: result });
  } catch (e) {
    if (e instanceof KbError) return apiErr(kbErrorStatus(e.code), e.message);
    throw e;
  }
}
