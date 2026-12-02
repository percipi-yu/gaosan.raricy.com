import { getCurrentUser, hasAdminRights } from '@/lib/auth';
import { apiErr, apiOk } from '@/lib/format';
import {
  checkAdminDmRate,
  MAX_DM_RECIPIENTS,
  sendAdminDirectMessages,
} from '@/lib/admin-dm-service';

// POST /api/admin/dm —— 管理员**批量私聊**（给多个用户各发一条相同的私聊消息）。
//
// body: { userIds: string[], content: string }
//
// 【与 /api/admin/broadcast 的区别】那是写通知（铃铛里的一条），这里是**真的建/复用
// 私聊会话并发消息** —— 收件人能在「私聊」里直接回复。所以它有限额（单次 ≤
// MAX_DM_RECIPIENTS 人、同一管理员 6 次/分钟），并把「谁没发出去、为什么」如实返回。
// 单次上限之所以是 20，是因为每个收件人都要过「发起会话 20/分钟」那道闸（见
// admin-dm-service 文件头），抬高它只会得到「发了一半 + 一片触发限频」。
//
// 权限：管理员及以上（admin / owner）。页面闸门只挡界面，这里再判一次。
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return apiErr(401, '请先登录');
  if (!hasAdminRights(user)) return apiErr(403, '需要管理员权限');

  if (!checkAdminDmRate(user.id)) {
    return apiErr(429, '批量私聊过于频繁，请稍后再试');
  }

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return apiErr(400, '请求格式错误');

  const result = await sendAdminDirectMessages({
    adminId: user.id,
    adminRole: user.role,
    recipientIds: body.userIds,
    content: body.content,
  });

  if ('error' in result) {
    const code = result.error === 'forbidden' ? 403 : result.error === 'too_many' ? 413 : 400;
    return apiErr(code, result.message);
  }

  const skippedText =
    result.skipped.length > 0
      ? `，${result.skipped.length} 人未发送（无需重复勾选的操作见页面提示）`
      : '';
  return apiOk(
    { sent: result.sent, skipped: result.skipped, max: MAX_DM_RECIPIENTS },
    `已发送给 ${result.sent} 人${skippedText}`
  );
}
