// ─────────────────────────────────────────────────────────────────────────────
// admin-dm-service.ts — 管理员**批量私聊**（给多个用户各发一条相同的私聊消息）
//
// 【与「群发通知」的区别】广播通知（broadcast-service）写的是 notifications 表，只是
// 铃铛里的一条消息；本服务真的**建/复用私聊会话**并往里发消息 —— 收件人在「私聊」里
// 看到对话、能直接回复。所以两者的闸门与代价都不同：广播一次一万人都行，批量私聊
// 会真的产生会话行与消息行，必须限量。
//
// 【上限】单次最多 `MAX_RECIPIENTS` 人（一次请求里逐条发，不是事务：一个人失败不该
// 把其余人一起回滚）。
//
// ⚠️ 这个数字不是随便拍的，它是被**下一道闸**顶住的：每个收件人都要过一次
// `startDirectChannel`，而那条路自带「发起会话 20/分钟」（`RULES.chatNewChannel`），
// 且**复用已有会话也照样扣额度**。所以单次 50 人的批次会在第 21 个开始一路
// `rate_limited` —— 界面会如实报「已发送 20 人，触发限频 30 人」，但那不是一个能用的
// 功能。两个数字必须一起看：单次上限 ⊆ 每分钟发起额度。
// （2026-11 由 50 收到 20，就是这条约束的落地。）
//
// 【谁能用】管理员及以上（admin / owner）。页面与接口都判 —— 只藏按钮挡不住 curl。
//
// ⚠️ 目标必须是 **core+**：讨论（含私聊）本身就是 core+ 功能（startDirectChannel 里
// 会拒掉非 core），给普通用户发私聊他既看不到也没有入口。这类目标记为
// `skipped: 'not_core'` 而不是失败 —— 是「不可达」而不是「出错了」。
// ─────────────────────────────────────────────────────────────────────────────

import { prisma } from './db';
import { hasAdminRights } from './auth';
import { rateLimit } from './rate-limit';
import { sendMessage, startDirectChannel } from './chat-service';
import { CHAT_TEXT_MAX } from './chat-shared';

/**
 * 单次批量私聊的人数上限（理由见文件头：它被「发起会话 20/分钟」顶住，不能更大）。
 */
export const MAX_DM_RECIPIENTS = 20;

export type AdminDmSkipReason =
  | 'self'
  | 'duplicate'
  | 'not_found'
  | 'archived'
  | 'not_core'
  | 'channel_failed'
  | 'send_failed'
  | 'rate_limited';

export interface AdminDmSkipped {
  userId: string;
  reason: AdminDmSkipReason;
}

export interface AdminDmResult {
  /** 真正发出消息的人数（复用已有会话也算）。 */
  sent: number;
  /** 未发送的人与原因。 */
  skipped: AdminDmSkipped[];
}

/**
 * 给一批用户各发一条相同的私聊消息。
 *
 * 【为什么逐条而不是一个事务】一个人失败（被归档、频道建不出来、限频）不该回滚前面
 * 已经发出去的 —— 用户会看到「发了 3 个人，第 4 个失败」，这是可理解的结果；全部回滚
 * 则要重新挑人、重新发。返回的 skipped 就是让调用方能如实交代。
 */
export async function sendAdminDirectMessages(params: {
  adminId: string;
  adminRole?: string;
  recipientIds: unknown;
  content: unknown;
}): Promise<AdminDmResult | { error: 'forbidden' | 'invalid' | 'too_many' | 'empty'; message: string }> {
  if (!hasAdminRights({ role: params.adminRole })) {
    return { error: 'forbidden', message: '需要管理员权限' };
  }

  const content = typeof params.content === 'string' ? params.content.trim() : '';
  if (!content) return { error: 'empty', message: '私聊内容不能为空' };
  if (content.length > CHAT_TEXT_MAX) {
    return { error: 'invalid', message: `私聊内容不能超过 ${CHAT_TEXT_MAX} 字` };
  }

  const raw = params.recipientIds;
  if (!Array.isArray(raw) || raw.length === 0) {
    return { error: 'invalid', message: '请至少选择一位接收人' };
  }
  // 去重（同一个人被勾两次不该收到两条），保持第一次出现的顺序。
  const ids: string[] = [];
  const seen = new Set<string>();
  let duplicate = 0;
  for (const item of raw) {
    if (typeof item !== 'string' || !item) continue;
    if (seen.has(item)) {
      duplicate += 1;
      continue;
    }
    seen.add(item);
    ids.push(item);
  }
  if (!ids.length) return { error: 'invalid', message: '请至少选择一位接收人' };
  if (ids.length > MAX_DM_RECIPIENTS) {
    return { error: 'too_many', message: `单次最多发送给 ${MAX_DM_RECIPIENTS} 人` };
  }

  const skipped: AdminDmSkipped[] = [];
  // 去重掉的那几个记在「同一个人的第二个 id」上没意义 —— 用占位 id 记一次总数即可。
  if (duplicate > 0) skipped.push({ userId: '', reason: 'duplicate' });

  const users = await prisma.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, role: true, archivedAt: true },
  });
  const byId = new Map(users.map((u) => [u.id, u]));

  let sent = 0;
  for (const id of ids) {
    if (id === params.adminId) {
      skipped.push({ userId: id, reason: 'self' });
      continue;
    }
    const user = byId.get(id);
    if (!user) {
      // ⚠️ 归档账号也落在这里：`src/lib/db.ts` 的 withArchiveScope 让带 archivedAt 的
      // 用户在查询里等于不存在，所以下面的 archived 分支通常不可达（留作防御）。
      skipped.push({ userId: id, reason: 'not_found' });
      continue;
    }
    if (user.archivedAt) {
      skipped.push({ userId: id, reason: 'archived' });
      continue;
    }
    if (!['core', 'volunteer', 'admin', 'owner'].includes(user.role)) {
      skipped.push({ userId: id, reason: 'not_core' });
      continue;
    }

    const channel = await startDirectChannel(params.adminId, id);
    if (!channel.ok) {
      // startDirectChannel 自带「发起会话」限频（20/分钟）：命中时如实报，别当成网络错。
      skipped.push({
        userId: id,
        reason: channel.message.includes('频繁') ? 'rate_limited' : 'channel_failed',
      });
      continue;
    }

    const result = await sendMessage({
      channelId: channel.channel.id,
      authorId: params.adminId,
      content,
    });
    if (!result.ok) {
      skipped.push({
        userId: id,
        reason: result.error === 'rateLimited' ? 'rate_limited' : 'send_failed',
      });
      continue;
    }
    sent += 1;
  }

  return { sent, skipped };
}

/** 批量私聊的限频桶：同一个管理员每分钟最多发起几次批量（每次最多 50 人）。 */
export function checkAdminDmRate(adminId: string): boolean {
  return rateLimit(`admin-dm:${adminId}`, { limit: 6, windowMs: 60 * 1000 }).allowed;
}
