// ─────────────────────────────────────────────────────────────────────────────
// auth.ts — 服务端取当前用户 + 角色/禁言判定
//
// 会话解析语义：
//   1. 读 cookie → 验签 → 得到 { uid, sv }
//   2. 按 uid 载入用户；比对 sv 与 user.sessionVersion，不一致 → 视为未登录
//   3. 角色体系 user → core → volunteer → admin → owner（逐档包含，判定见下面的 isXxx）
//
// 【volunteer 这一档是本仓新增的】raricy.com 原本只有 user/core/admin/owner。
// 本站（高三：？）的设计要求「志愿者」居中：能审核知识库、能对**低于自己**的档位执法。
// 判定仍然集中在两处 —— 这里的谓词、admin-user-service.ts 的 ROLES —— 别在别处
// 手写 `role === 'xxx'`；错一处不报错，只是某一处静默少给或多给权限。
// ─────────────────────────────────────────────────────────────────────────────

import { cookies } from 'next/headers';
import { prisma } from './db';
import { nowForDb } from './db-time';
import { SESSION_COOKIE, verifySessionToken } from './session';
import type { Prisma } from '@prisma/client';

/**
 * SafeUser 形状的字段投影。导出给需要「拿到一个能当审计主体的用户」的调用方复用
 * （admin-user-service 的 loadSafeUserByUsername / loadDefaultOwner，进而给运维 CLI），
 * 避免同一份 29 列抄两遍、日后加字段只改一处。
 */
export const PUBLIC_USER_SELECT = {
  id: true,
  username: true,
  email: true,
  avatarPath: true,
  bio: true,
  createdAt: true,
  lastLogin: true,
  sessionVersion: true,
  archivedAt: true,
  archiveReason: true,
  archivedBy: true,
  role: true,
  isBanned: true,
  banUntil: true,
  banReason: true,
  driedFish: true,
  notifyLike: true,
  notifyEdit: true,
  notifyDelete: true,
  notifyAdmin: true,
  showRecentBlogs: true,
  showRecentComments: true,
  focusMode: true,
  focusHideCategories: true,
  focusBlockLobby: true,
  focusBlockGames: true,
  focusBlockFishTrade: true,
  // 头像框的装备态（见迁移 20 头部的取舍）。**只为了让调用方能算出 frameUrl** ——
  // 拿到 SafeUser 的地方请一律走 frame-service.frameUrlFor(user)，
  // 别直接读这两列：绕过判定 = 到期的框永远戴着，而那不报错。
  equippedFrameKey: true,
  equippedFrameExpiresAt: true,
} as const;

/**
 * 当前用户的安全形状 —— **由 `PUBLIC_USER_SELECT` 派生**，不是 `Omit<User, 两个敏感列>`。
 * 用 Omit 会把未投影的列也带进类型（例如 `equippedBubbleKey` /
 * `equippedBubbleExpiresAt`），于是「类型上有、运行时 undefined」，消费方读它不报错。
 * 从投影派生让类型与真实返回值始终一致；要加字段请改上面的投影。
 */
export type SafeUser = Prisma.UserGetPayload<{ select: typeof PUBLIC_USER_SELECT }>;

/** 读取并校验当前登录用户；未登录 / 会话失效返回 null。 */
export async function getCurrentUser(): Promise<SafeUser | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;

  const payload = await verifySessionToken(token);
  if (!payload) return null;

  const user = await prisma.user.findUnique({
    where: { id: payload.uid },
    select: PUBLIC_USER_SELECT,
  });
  if (!user) return null;

  // session_version 失效检查：重置密码 / 禁言 / 强制下线都会递增版本 → 旧 cookie 立即作废
  if ((user.sessionVersion ?? 0) !== payload.sv) return null;

  return user;
}

// ── 角色判定（逐档包含：user < core < volunteer < admin < owner）────────────

export function isOwner(u: { role?: string; archivedAt?: Date | null } | null): boolean {
  return !!u && !u.archivedAt && u.role === 'owner';
}
export function hasAdminRights(u: { role?: string; archivedAt?: Date | null } | null): boolean {
  return !!u && !u.archivedAt && (u.role === 'admin' || u.role === 'owner');
}
/**
 * 志愿者及以上（volunteer / admin / owner）。
 *
 * 与 `hasAdminRights` 是两档，**别合并**：管理员档才管站务（提权、归档、发公告），
 * 志愿者只管「审核知识库」与「对严格低于自己的档位执法」。合并等于把整片管理面板
 * 下放给志愿者，而那不会报错，只是权限静默放大。
 */
export function hasVolunteerRights(u: { role?: string; archivedAt?: Date | null } | null): boolean {
  return !!u && !u.archivedAt && (u.role === 'volunteer' || u.role === 'admin' || u.role === 'owner');
}
export function isCoreUser(u: { role?: string; archivedAt?: Date | null } | null): boolean {
  return (
    !!u &&
    !u.archivedAt &&
    (u.role === 'core' || u.role === 'volunteer' || u.role === 'admin' || u.role === 'owner')
  );
}

/**
 * 档位序数：**只用于比较**，不要拿来做加减，也不要存库。
 *
 * 与 `kb-visibility.ts` 的 `ROLE_RANK` 必须是同一张表（那份是零依赖模块、客户端要用，
 * 不能 import 这份拖着 prisma 的文件），改一处就要同步另一处。
 * 未知角色按 `user` 处理 —— 宁可少给权限，不可多给。
 */
export const ROLE_RANK: Record<string, number> = {
  user: 0,
  core: 1,
  volunteer: 2,
  admin: 3,
  owner: 4,
};

/** `role` 是否**严格高于** `other`（同档 false）。用于「只能处置低于自己的档位」。 */
export function isRoleAbove(
  role: string | null | undefined,
  other: string | null | undefined
): boolean {
  return (ROLE_RANK[role ?? 'user'] ?? 0) > (ROLE_RANK[other ?? 'user'] ?? 0);
}

/**
 * 当前是否处于禁言中（含自动过期判定）。
 *
 * 【为什么用 nowForDb() 而不是 new Date()】banUntil 存的是「UTC+8 墙上时间」
 * （banUser 按 nowForDb() + hours 计算 —— 写入与比较必须用同一把尺子）。
 * 若拿真实 UTC 的 new Date() 去比，两把尺子差 8 小时 —— 禁言 1 小时会实际生效 9 小时。
 * 比较双方必须用同一个时钟。见 src/lib/db-time.ts。
 */
export function isCurrentlyBanned(
  // 接受 null：getCurrentUser() 返回 SafeUser | null，三个角色函数也都收 | null。
  // 若此处不收，调用方漏判 null 就是 TypeError → 500。签名保持一致，未登录视为未禁言
  //（是否放行由调用方的登录检查负责，不是本函数的职责）。
  u: { isBanned?: boolean | null; banUntil?: Date | null } | null | undefined
): boolean {
  if (!u || !u.isBanned) return false;
  if (u.banUntil && nowForDb() > u.banUntil) return false; // 已过期
  return true;
}
