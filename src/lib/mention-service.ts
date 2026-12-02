// @ 选人读路径：只返回当前评论区 / 会话里可被提及的用户，不暴露角色或成员状态。
import { prisma } from './db';
import { nowForDb } from './db-time';
import { canAccessChannel, CHAT_KIND_LOBBY } from './chat-service';
import { FOCUS_LOBBY_NOT_BLOCKED_WHERE } from './focus-mode';
import type { Prisma } from '@prisma/client';
import type { MentionScope, MentionUser } from './mention-shared';

export async function suggestMentionUsers(
  scope: MentionScope,
  query: string,
  viewer: { id: string; lobbyBlocked: boolean },
): Promise<MentionUser[] | null> {
  const where: Prisma.UserWhereInput = {
    role: { in: ['core', 'volunteer', 'admin', 'owner'] },
    id: { not: viewer.id },
    username: { startsWith: query },
  };
  if (scope.kind === 'comment') {
    // 评论对所有 core+ 可读；文章的对外档位不改变评论区的权限。
    const blog = await prisma.blog.findFirst({
      where: { id: scope.id, ignore: false }, select: { id: true },
    });
    if (!blog) return null;
  } else if (scope.kind === 'kb') {
    // 知识库评论区与博客评论区同档：只要求条目存在且未软删、已通过审核
    // （可见性由条目的 core / public 档决定，与「谁能被 @」无关 —— 候选人是全站 core+）。
    const entry = await prisma.kbEntry.findFirst({
      where: { id: scope.id, deletedAt: null, status: 'approved' }, select: { id: true },
    });
    if (!entry) return null;
  } else {
    const access = await canAccessChannel(scope.id, viewer.id, viewer.lobbyBlocked);
    if (!access.allowed) return null;
    // 与讨论提及通知同档：禁言者进不了讨论，大区对「屏蔽了大区」的账号不可见。
    where.OR = [
      { isBanned: false }, { isBanned: null }, { banUntil: { lt: nowForDb() } },
    ];
    where.chatMembers = access.kind === CHAT_KIND_LOBBY
      ? { none: { channelId: scope.id, mutedAt: { not: null } } }
      : { some: { channelId: scope.id, mutedAt: null } };
    // 大区候选人不含「专注模式屏蔽了大区」的账号（他们收不到大区 @ 通知，列出来
    // 会让发送者以为叫得动）。这段 where 是 focus-mode 判据的 **Prisma 编码**，
    // 常量与 null 语义的对齐说明都写在 focus-mode.ts 里 —— 别在这里手写一份。
    if (access.kind === CHAT_KIND_LOBBY) {
      Object.assign(where, FOCUS_LOBBY_NOT_BLOCKED_WHERE);
    }
  }
  return prisma.user.findMany({
    where, select: { id: true, username: true }, orderBy: { username: 'asc' }, take: 8,
  });
}
