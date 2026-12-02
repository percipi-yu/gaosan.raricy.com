import { getCurrentUser, hasVolunteerRights } from '@/lib/auth';
import { apiErr } from '@/lib/format';
import { kbErrorStatus, KbError, setKbCategory } from '@/lib/kb-service';

// POST /api/kb/:id/category —— 给条目补 / 改栏目（志愿者及以上）。
//
// 【为什么单独一个接口】投稿表单里的栏目是作者填的；实际有大量条目投稿时没选
// （「先审了再说」）。审核者更清楚它该归到哪个学科，所以要有一条允许审核者**事后
// 分类**的路径。它只动栏目一列，不碰状态 / revision / 正文（见 kb-service.setKbCategory）。
//
// body: { category_id: number | null } —— null / 空串 = 清空（改回未分类）。
// 页面闸门与接口闸门同档：审核区只给志愿者渲染，这里再判一次（只藏按钮挡不住 curl）。
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return apiErr(401, '请先登录');
  if (!hasVolunteerRights(user)) return apiErr(403, '需要志愿者及以上权限');

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return apiErr(400, '请求格式错误');

  const { id } = await ctx.params;
  try {
    const result = await setKbCategory({
      id,
      actor: { id: user.id, role: user.role ?? 'user' },
      categoryId: body.category_id,
    });
    return Response.json({ code: 200, message: '栏目已更新', data: result });
  } catch (e) {
    if (e instanceof KbError) return apiErr(kbErrorStatus(e.code), e.message);
    throw e;
  }
}
